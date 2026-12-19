resource "azurerm_virtual_network" "app" {
  name                = var.name
  resource_group_name = var.resource_group.name
  location            = var.resource_group.location
  address_space       = [var.vnet_cidr]
  tags                = var.resource_group.tags
}

resource "azurerm_subnet" "apps" {
  name                 = "apps"
  resource_group_name  = var.resource_group.name
  virtual_network_name = azurerm_virtual_network.app.name
  address_prefixes     = [cidrsubnet(var.vnet_cidr, 7, 0)]
  service_endpoints    = ["Microsoft.Storage"]
  delegation {
    name = "container-apps"
    service_delegation {
      name    = "Microsoft.App/environments"
      actions = ["Microsoft.Network/virtualNetworks/subnets/join/action"]
    }
  }
}

resource "azurerm_subnet" "postgres" {
  name                            = "postgres"
  resource_group_name             = var.resource_group.name
  virtual_network_name            = azurerm_virtual_network.app.name
  address_prefixes                = [cidrsubnet(var.vnet_cidr, 8, 2)]
  default_outbound_access_enabled = false
}

resource "azurerm_network_security_group" "postgres" {
  name                = "nsg-${var.name}-postgres"
  resource_group_name = var.resource_group.name
  location            = var.resource_group.location
  tags                = var.resource_group.tags

  security_rule {
    name                       = "AllowPostgresFromApps"
    priority                   = 100
    direction                  = "Inbound"
    access                     = "Allow"
    protocol                   = "Tcp"
    source_port_range          = "*"
    destination_port_range     = "5432"
    source_address_prefix      = azurerm_subnet.apps.address_prefixes[0]
    destination_address_prefix = azurerm_subnet.postgres.address_prefixes[0]
  }

  security_rule {
    name                       = "DenyOtherInbound"
    priority                   = 110
    direction                  = "Inbound"
    access                     = "Deny"
    protocol                   = "*"
    source_port_range          = "*"
    destination_port_range     = "*"
    source_address_prefix      = "*"
    destination_address_prefix = "*"
  }
}

resource "azurerm_subnet_network_security_group_association" "postgres" {
  subnet_id                 = azurerm_subnet.postgres.id
  network_security_group_id = azurerm_network_security_group.postgres.id
}

resource "azurerm_public_ip" "egress" {
  name                = "pip-${var.name}-egress"
  resource_group_name = var.resource_group.name
  location            = var.resource_group.location
  allocation_method   = "Static"
  sku                 = "Standard"
  tags                = var.resource_group.tags
}

resource "azurerm_nat_gateway" "postgres" {
  name                = "nat-${var.name}-postgres"
  resource_group_name = var.resource_group.name
  location            = var.resource_group.location
  sku_name            = "Standard"
  tags                = var.resource_group.tags
}

resource "azurerm_nat_gateway_public_ip_association" "postgres" {
  nat_gateway_id       = azurerm_nat_gateway.postgres.id
  public_ip_address_id = azurerm_public_ip.egress.id
}

resource "azurerm_subnet_nat_gateway_association" "postgres" {
  subnet_id      = azurerm_subnet.postgres.id
  nat_gateway_id = azurerm_nat_gateway.postgres.id
}
