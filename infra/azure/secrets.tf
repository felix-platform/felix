resource "azurerm_key_vault" "secrets" {
  for_each                   = toset(["app", "migrate"])
  name                       = "kv-${substr(each.key, 0, 1)}-${local.unique}"
  location                   = var.location
  resource_group_name        = azurerm_resource_group.app.name
  tenant_id                  = data.azurerm_client_config.current.tenant_id
  sku_name                   = "standard"
  rbac_authorization_enabled = true
  purge_protection_enabled   = local.production
  soft_delete_retention_days = local.production ? 90 : 7
  tags                       = local.tags
}

resource "azurerm_role_assignment" "provisioner" {
  for_each             = azurerm_key_vault.secrets
  scope                = each.value.id
  role_definition_name = "Key Vault Secrets Officer"
  principal_id         = data.azurerm_client_config.current.object_id
}

resource "random_id" "session" {
  byte_length = 32
}

resource "azurerm_key_vault_secret" "session" {
  name         = "session-secret"
  key_vault_id = azurerm_key_vault.secrets["app"].id
  value        = random_id.session.hex
  depends_on   = [azurerm_role_assignment.provisioner]
}

resource "azurerm_key_vault_secret" "database" {
  for_each     = { app = "felix_runtime", migrate = "felix_migrator" }
  name         = "database-url"
  key_vault_id = azurerm_key_vault.secrets[each.key].id
  value        = "postgresql://${each.value}:${random_password.postgres[each.value].result}@${azurerm_postgresql_flexible_server.app.fqdn}:5432/${azurerm_postgresql_flexible_server_database.app.name}?sslmode=verify-full"
  depends_on   = [azurerm_role_assignment.provisioner]
}

resource "azurerm_role_assignment" "vault" {
  for_each             = { api = "app", migrate = "migrate" }
  scope                = azurerm_key_vault.secrets[each.value].id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.app[each.key].principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_role_assignment" "database" {
  for_each             = toset(["worker", "migrate"])
  scope                = azurerm_key_vault_secret.database["app"].resource_versionless_id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.app[each.key].principal_id
  principal_type       = "ServicePrincipal"
}
