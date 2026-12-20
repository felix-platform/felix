output "vault_name" {
  value = azurerm_key_vault.secrets["app"].name
}

output "vault_uri" {
  value = azurerm_key_vault.secrets["app"].vault_uri
}

output "migrator_uri" {
  value = azurerm_key_vault.secrets["migrate"].vault_uri
}
