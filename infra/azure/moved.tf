moved {
  from = azurerm_virtual_network.app
  to   = module.network.azurerm_virtual_network.app
}

moved {
  from = azurerm_subnet.apps
  to   = module.network.azurerm_subnet.apps
}

moved {
  from = azurerm_subnet.postgres
  to   = module.network.azurerm_subnet.postgres
}

moved {
  from = azurerm_log_analytics_workspace.app
  to   = module.monitoring.azurerm_log_analytics_workspace.app
}

moved {
  from = azurerm_container_registry.app
  to   = module.container_registry.azurerm_container_registry.app
}

moved {
  from = azurerm_role_assignment.pull
  to   = module.container_registry.azurerm_role_assignment.pull
}

moved {
  from = azurerm_storage_account.files
  to   = module.storage.azurerm_storage_account.files
}

moved {
  from = azurerm_storage_share.output
  to   = module.storage.azurerm_storage_share.output
}

moved {
  from = azurerm_container_app_environment_storage.output
  to   = module.storage.azurerm_container_app_environment_storage.output
}

moved {
  from = azurerm_private_dns_zone.postgres
  to   = module.postgresql.azurerm_private_dns_zone.postgres
}

moved {
  from = azurerm_private_dns_zone_virtual_network_link.postgres
  to   = module.postgresql.azurerm_private_dns_zone_virtual_network_link.postgres
}

moved {
  from = random_password.postgres
  to   = module.postgresql.random_password.postgres
}

moved {
  from = azurerm_postgresql_flexible_server.app
  to   = module.postgresql.azurerm_postgresql_flexible_server.app
}

moved {
  from = azurerm_postgresql_flexible_server_database.app
  to   = module.postgresql.azurerm_postgresql_flexible_server_database.app
}

moved {
  from = azurerm_key_vault.secrets
  to   = module.key_vault.azurerm_key_vault.secrets
}

moved {
  from = azurerm_role_assignment.provisioner
  to   = module.key_vault.azurerm_role_assignment.provisioner
}

moved {
  from = random_id.session
  to   = module.key_vault.random_id.session
}

moved {
  from = azurerm_key_vault_secret.session
  to   = module.key_vault.azurerm_key_vault_secret.session
}

moved {
  from = azurerm_key_vault_secret.database
  to   = module.key_vault.azurerm_key_vault_secret.database
}

moved {
  from = azurerm_role_assignment.vault
  to   = module.key_vault.azurerm_role_assignment.vault
}

moved {
  from = azurerm_role_assignment.database
  to   = module.key_vault.azurerm_role_assignment.database
}
