output "virtual_network_id" {
  value = azurerm_virtual_network.app.id
}

output "apps_subnet_id" {
  value = azurerm_subnet.apps.id
}

output "database_subnet_id" {
  value = azurerm_subnet.postgres.id
  depends_on = [
    azurerm_subnet_network_security_group_association.postgres,
    azurerm_nat_gateway_public_ip_association.postgres,
    azurerm_subnet_nat_gateway_association.postgres,
  ]
}

output "apps_subnet_cidr" {
  value = azurerm_subnet.apps.address_prefixes[0]
}
