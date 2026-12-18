output "origin" {
  value = "https://${local.prefix}.${azurerm_container_app_environment.app.default_domain}"
}

output "vault_name" {
  value = azurerm_key_vault.secrets["app"].name
}

output "deployment" {
  description = "Non-secret inputs for migration and release. No database passwords or storage keys."
  value = {
    name           = local.prefix
    environment    = var.environment
    location       = var.location
    subscription   = data.azurerm_client_config.current.subscription_id
    group          = azurerm_resource_group.app.name
    environment_id = azurerm_container_app_environment.app.id
    origin         = "https://${local.prefix}.${azurerm_container_app_environment.app.default_domain}"
    registry       = azurerm_container_registry.app.login_server
    registry_id    = azurerm_container_registry.app.id
    vault_uri      = azurerm_key_vault.secrets["app"].vault_uri
    migrator_uri   = azurerm_key_vault.secrets["migrate"].vault_uri
    storage_name   = azurerm_container_app_environment_storage.output.name
    identities     = { for key, value in azurerm_user_assigned_identity.app : key => value.id }
    tags           = local.tags
  }
}
