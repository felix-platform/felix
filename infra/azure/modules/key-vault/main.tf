resource "azurerm_key_vault" "secrets" {
  for_each                   = var.names
  name                       = each.value
  location                   = var.resource_group.location
  resource_group_name        = var.resource_group.name
  tenant_id                  = var.tenant_id
  sku_name                   = "standard"
  rbac_authorization_enabled = true
  purge_protection_enabled   = var.purge_protection_enabled
  soft_delete_retention_days = var.soft_delete_retention_days
  tags                       = var.resource_group.tags
}

resource "azurerm_role_assignment" "provisioner" {
  for_each             = azurerm_key_vault.secrets
  scope                = each.value.id
  role_definition_name = "Key Vault Secrets Officer"
  principal_id         = var.provisioner_id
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
  for_each     = azurerm_key_vault.secrets
  name         = "database-url"
  key_vault_id = each.value.id
  value        = var.database_urls[each.key]
  depends_on   = [azurerm_role_assignment.provisioner]
}

resource "azurerm_key_vault_secret" "ca" {
  for_each     = azurerm_key_vault.secrets
  name         = "database-ca"
  key_vault_id = each.value.id
  value        = var.database_ca
  depends_on   = [azurerm_role_assignment.provisioner]
}

resource "azurerm_role_assignment" "vault" {
  for_each             = { api = "app", migrate = "migrate" }
  scope                = azurerm_key_vault.secrets[each.value].id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = var.principal_ids[each.key]
  principal_type       = "ServicePrincipal"
}

resource "azurerm_role_assignment" "database" {
  for_each             = setintersection(toset(["migrate", "worker"]), toset(keys(var.principal_ids)))
  scope                = azurerm_key_vault_secret.database["app"].resource_versionless_id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = var.principal_ids[each.key]
  principal_type       = "ServicePrincipal"
}

resource "azurerm_role_assignment" "worker_ca" {
  count                = contains(keys(var.principal_ids), "worker") ? 1 : 0
  scope                = azurerm_key_vault_secret.ca["app"].resource_versionless_id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = var.principal_ids["worker"]
  principal_type       = "ServicePrincipal"
}
