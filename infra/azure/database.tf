resource "random_password" "postgres" {
  for_each    = toset(["felix_migrator", "felix_runtime"])
  length      = 40
  special     = false
  min_upper   = 2
  min_lower   = 2
  min_numeric = 2
}

resource "azurerm_postgresql_flexible_server" "app" {
  name                          = "pg-${local.prefix}-${random_id.suffix.hex}"
  resource_group_name           = azurerm_resource_group.app.name
  location                      = var.location
  version                       = "17"
  administrator_login           = "felix_migrator"
  administrator_password        = random_password.postgres["felix_migrator"].result
  sku_name                      = var.postgres_sku
  storage_mb                    = 32768
  auto_grow_enabled             = true
  backup_retention_days         = local.production ? 35 : 7
  delegated_subnet_id           = azurerm_subnet.postgres.id
  private_dns_zone_id           = azurerm_private_dns_zone.postgres.id
  public_network_access_enabled = false
  tags                          = local.tags
  depends_on                    = [azurerm_private_dns_zone_virtual_network_link.postgres]

  lifecycle {
    prevent_destroy = true
    ignore_changes  = [zone]
  }
}

resource "azurerm_postgresql_flexible_server_database" "app" {
  name      = var.name
  server_id = azurerm_postgresql_flexible_server.app.id
  charset   = "UTF8"
  collation = "en_US.utf8"
  lifecycle {
    prevent_destroy = true
  }
}
