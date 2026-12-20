output "virtual_network_id" {
  value = azurerm_virtual_network.app.id
}

output "apps_subnet_id" {
  value = azurerm_subnet.apps.id
}

output "database_subnet_id" {
  value = azurerm_subnet.postgres.id
}
