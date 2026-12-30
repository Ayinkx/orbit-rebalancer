// DCA (Dollar Cost Averaging) strategy implementation
use soroban_sdk::{token::TokenClient, Address, Env, Map};
use crate::{types::*, portfolio, PortfolioRebalancer};

/// Configure DCA settings for a portfolio.
///
/// Only the portfolio owner or configured steward may call this function.
pub fn configure_dca(
    env: &Env,
    portfolio_id: u64,
    enabled: bool,
    amount: i128,
    interval: u64,
) -> Result<(), Error> {
    let portfolio = PortfolioRebalancer::load_portfolio(env, portfolio_id)?;

    let steward = env
        .storage()
        .persistent()
        .get(&DataKey::Steward(portfolio_id))
        .unwrap_or(portfolio.user.clone());

    steward.require_auth();

    if enabled {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        if interval == 0 {
            return Err(Error::InvalidCooldown);
        }
    }

    let config = DCAConfig {
        enabled,
        amount,
        interval,
        next_execution: if enabled {
            env.ledger().timestamp() + interval
        } else {
            0
        },
    };

    env.storage()
        .persistent()
        .set(&DataKey::DCAConfig(portfolio_id), &config);

    Ok(())
}

/// Execute DCA for a portfolio when its configured schedule has arrived.
///
/// The configured amount is divided according to the portfolio's target
/// allocations and each share is transferred from the steward, who must sign.
/// This operation does not update the last rebalance timestamp.
pub fn execute_dca(env: &Env, portfolio_id: u64) -> Result<(), Error> {
    if let Some(true) = env.storage().instance().get(&DataKey::EmergencyStop) {
        return Err(Error::EmergencyStop);
    }

    let mut portfolio = PortfolioRebalancer::load_portfolio(env, portfolio_id)?;

    let steward: Address = env
        .storage()
        .persistent()
        .get(&DataKey::Steward(portfolio_id))
        .unwrap_or(portfolio.user.clone());
    steward.require_auth();

    let mut config: DCAConfig = match env
        .storage()
        .persistent()
        .get(&DataKey::DCAConfig(portfolio_id))
    {
        Some(config) => config,
        None => return Err(Error::InvalidAmount),
    };

    if !config.enabled {
        return Err(Error::InvalidAmount);
    }

    let current_timestamp = env.ledger().timestamp();

    if current_timestamp < config.next_execution {
        return Err(Error::InvalidCooldown);
    }

    if !portfolio.is_active {
        return Err(Error::PortfolioPaused);
    }

    // Split the amount by target allocation, move each share into the contract
    // and credit the portfolio with exactly what was moved.
    let mut purchased: Map<Address, i128> = Map::new(env);
    for (asset, target_pct) in portfolio.target_allocations.iter() {
        let to_invest = config
            .amount
            .checked_mul(target_pct as i128)
            .ok_or(Error::ArithmeticOverflow)?
            / (ALLOCATION_DENOMINATOR as i128);
        if to_invest > 0 {
            TokenClient::new(env, &asset).transfer(
                &steward,
                &env.current_contract_address(),
                &to_invest,
            );
            let current: i128 = portfolio.current_balances.get(asset.clone()).unwrap_or(0);
            portfolio
                .current_balances
                .set(asset.clone(), current + to_invest);
            purchased.set(asset, to_invest);
        }
    }

    let reflector_address = env
        .storage()
        .instance()
        .get(&DataKey::ReflectorAddress)
        .unwrap();

    let reflector_client = crate::reflector::ReflectorClient::new(env, &reflector_address);

    let total_value = match portfolio::calculate_portfolio_value(
        env,
        &portfolio.current_balances,
        &portfolio.asset_decimals,
        &reflector_client,
    ) {
        Ok(value) => value,
        Err(_) => return Err(Error::StaleData),
    };

    portfolio.total_value = total_value;
    config.next_execution = current_timestamp + config.interval;

    env.storage()
        .persistent()
        .set(&DataKey::PortfolioV2(portfolio_id), &portfolio);

    env.storage()
        .persistent()
        .set(&DataKey::DCAConfig(portfolio_id), &config);

    // Emit event
    portfolio::emit_dca_executed(env, portfolio_id, config.amount, purchased, current_timestamp);
    Ok(())
}
