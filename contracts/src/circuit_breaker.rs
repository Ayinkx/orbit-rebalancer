use soroban_sdk::{Address, Env, Map, Symbol};
use crate::reflector::ReflectorClient;
use crate::types::{CircuitBreakerConfig, Error, PauseReason, MIN_CIRCUIT_BREAKER_WINDOW_SECONDS};

/// Refuses a rebalance while a price is too far from its recent average.
///
/// The threshold is each portfolio's own setting, so a trip concerns only the
/// portfolio being rebalanced. It clears by itself once the price settles; the
/// contract-wide stop stays in the admin's hands (`set_emergency_stop`).
pub fn check_volatility(
    env: &Env,
    config: &CircuitBreakerConfig,
    client: &ReflectorClient,
    current_prices: &Map<Address, i128>,
) -> Result<(), Error> {
    for (asset, current_price) in current_prices.iter() {
        if config.window_seconds < MIN_CIRCUIT_BREAKER_WINDOW_SECONDS {
            return Err(Error::InvalidThreshold);
        }
        
        let records = (config.window_seconds / 60) as u32;
        
        // An empty price history (records == 0) would otherwise lead to a
        // divide-by-zero when averaging TWAP samples. Guard explicitly so we
        // fail safely instead of panicking/returning an invalid ratio.
        if records == 0 {
            return Err(Error::InvalidThreshold);
        }
        
        if let Some(historical_price) = client.twap(&crate::reflector::Asset::Stellar(asset.clone()), &records) {
            if historical_price > 0 {
                let diff = current_price - historical_price;
                let diff_abs = if diff < 0 { -diff } else { diff };
                let deviation_bps = (diff_abs * 10000) / historical_price;
                
                if deviation_bps > config.spike_threshold_bps as i128 {
                    env.events().publish(
                        (Symbol::new(env, "circuit_breaker_tripped"), asset.clone()),
                        (deviation_bps, PauseReason::VolatilityCircuitBreaker, env.ledger().timestamp() + config.window_seconds)
                    );
                    return Err(Error::CircuitBreakerTripped);
                }
            }
        }
    }
    Ok(())
}
