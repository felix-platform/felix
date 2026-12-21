# Keep the addresses from the original cloud root when upgrading an existing foundation.
moved {
  from = module.network
  to   = module.foundation.module.network
}

moved {
  from = module.monitoring
  to   = module.foundation.module.monitoring
}

moved {
  from = module.container_registry
  to   = module.foundation.module.container_registry
}

moved {
  from = module.postgresql
  to   = module.foundation.module.postgresql
}

moved {
  from = module.key_vault
  to   = module.foundation.module.key_vault
}

moved {
  from = module.storage
  to   = module.foundation.module.storage
}

moved {
  from = random_id.suffix
  to   = module.foundation.random_id.suffix
}

moved {
  from = azurerm_resource_group.app
  to   = module.foundation.azurerm_resource_group.app
}

moved {
  from = azurerm_container_app_environment.app
  to   = module.foundation.azurerm_container_app_environment.app
}

moved {
  from = azurerm_user_assigned_identity.app
  to   = module.foundation.azurerm_user_assigned_identity.app
}
