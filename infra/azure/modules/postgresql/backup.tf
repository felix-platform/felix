resource "azurerm_recovery_services_vault" "postgres" {
  name                = "rsv-${var.name}"
  resource_group_name = var.resource_group.name
  location            = var.resource_group.location
  sku                 = "Standard"
  tags                = var.resource_group.tags
}

resource "azurerm_backup_policy_vm" "postgres" {
  name                = "daily-postgres"
  resource_group_name = var.resource_group.name
  recovery_vault_name = azurerm_recovery_services_vault.postgres.name
  policy_type         = "V2"
  timezone            = "UTC"
  backup {
    frequency = "Daily"
    time      = "18:00"
  }

  retention_daily {
    count = var.backup_retention_days
  }
}

resource "azurerm_backup_protected_vm" "postgres" {
  resource_group_name = var.resource_group.name
  recovery_vault_name = azurerm_recovery_services_vault.postgres.name
  source_vm_id        = azurerm_linux_virtual_machine.postgres.id
  backup_policy_id    = azurerm_backup_policy_vm.postgres.id
  depends_on          = [azurerm_virtual_machine_extension.postgres]
}
