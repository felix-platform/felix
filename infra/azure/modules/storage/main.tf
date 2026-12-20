resource "azurerm_storage_account" "files" {
  name                            = var.name
  location                        = var.resource_group.location
  resource_group_name             = var.resource_group.name
  account_tier                    = "Standard"
  account_replication_type        = "LRS"
  min_tls_version                 = "TLS1_2"
  allow_nested_items_to_be_public = false
  network_rules {
    default_action             = "Deny"
    virtual_network_subnet_ids = [var.apps_subnet_id]
    bypass                     = ["AzureServices"]
  }
  tags = var.resource_group.tags
}

resource "azurerm_storage_share" "output" {
  name               = "output"
  storage_account_id = azurerm_storage_account.files.id
  quota              = 50
  lifecycle {
    prevent_destroy = true
  }
}

resource "azurerm_container_app_environment_storage" "output" {
  name                         = "output"
  container_app_environment_id = var.environment_id
  account_name                 = azurerm_storage_account.files.name
  share_name                   = azurerm_storage_share.output.name
  access_key                   = azurerm_storage_account.files.primary_access_key
  access_mode                  = "ReadWrite"
}
