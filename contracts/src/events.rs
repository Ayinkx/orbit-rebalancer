use soroban_sdk::{Env, Address, Symbol};

/// Step 1 of the two-step admin transfer: `current_admin` nominated
/// `pending_admin`, which does not hold any admin rights until it calls
/// `accept_admin`. Re-emitted whenever a proposal overwrites an earlier one.
pub fn emit_admin_proposed(env: &Env, current_admin: &Address, pending_admin: &Address) {
    env.events().publish(
        (Symbol::new(env, "admin_proposed"), current_admin.clone()),
        pending_admin.clone(),
    );
}


pub fn emit_admin_transferred(env: &Env, previous_admin: &Address, new_admin: &Address) {
    env.events().publish(
        (Symbol::new(env, "admin_transferred"), previous_admin.clone()),
        new_admin.clone(),
    );
}

/// Admin `admin` registered `operator` as a scoped operator: from here it may
/// call `admin_force_rebalance` and nothing else that is admin-gated.
pub fn emit_operator_added(env: &Env, admin: &Address, operator: &Address) {
    env.events().publish(
        (Symbol::new(env, "operator_added"), admin.clone()),
        operator.clone(),
    );
}

/// Admin `admin` revoked a previously registered `operator`; it can no longer
/// call `admin_force_rebalance`.
pub fn emit_operator_removed(env: &Env, admin: &Address, operator: &Address) {
    env.events().publish(
        (Symbol::new(env, "operator_removed"), admin.clone()),
        operator.clone(),
    );
}
