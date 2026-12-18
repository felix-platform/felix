resource "azurerm_storage_account" "files" {
  name                            = "files${local.unique}"
  location                        = var.location
  resource_group_name             = azurerm_resource_group.app.name
  account_tier                    = "Standard"
  account_replication_type        = "LRS"
  min_tls_version                 = "TLS1_2"
  allow_nested_items_to_be_public = false
  network_rules {
    default_action             = "Deny"
    virtual_network_subnet_ids = [azurerm_subnet.apps.id]
    bypass                     = ["AzureServices"]
  }
  tags = local.tags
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
  container_app_environment_id = azurerm_container_app_environment.app.id
  account_name                 = azurerm_storage_account.files.name
  share_name                   = azurerm_storage_share.output.name
  access_key                   = azurerm_storage_account.files.primary_access_key
  access_mode                  = "ReadWrite"
}
