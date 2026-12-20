output "vault_name" {
  value = module.key_vault.vault_name
}

output "deployment" {
  description = "Non-secret inputs for migration and release. No database passwords or storage keys."
  value = {
    name             = local.prefix
    environment      = var.environment
    location         = var.location
    subscription     = data.azurerm_client_config.current.subscription_id
    group            = azurerm_resource_group.app.name
    environment_id   = azurerm_container_app_environment.app.id
    origin           = "https://${local.prefix}.${azurerm_container_app_environment.app.default_domain}"
    registry         = module.container_registry.login_server
    registry_id      = module.container_registry.id
    vault_uri        = module.key_vault.vault_uri
    migrator_uri     = module.key_vault.migrator_uri
    felix_auth       = var.felix_auth
    felix_idp_issuer = var.felix_idp_issuer
    worker_enabled   = local.worker_enabled
    storage_name     = one(module.storage[*].storage_name)
    identities       = { for key, value in azurerm_user_assigned_identity.app : key => value.id }
    tags             = local.tags
  }
}
