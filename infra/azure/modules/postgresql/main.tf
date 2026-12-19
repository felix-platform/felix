locals {
  hostname = "db.${var.private_dns_zone_name}"
  image    = "postgres:17-bookworm@sha256:b05ed042e6779f57c6a9b67eb475035c254a7ac8b6dfb1280491aa5bd83da3b8"
  logins = {
    app     = "felix_runtime"
    migrate = "felix_migrator"
  }
}

resource "azurerm_private_dns_zone" "postgres" {
  name                = var.private_dns_zone_name
  resource_group_name = var.resource_group.name
  tags                = var.resource_group.tags
}

resource "azurerm_private_dns_zone_virtual_network_link" "postgres" {
  name                  = "postgres"
  resource_group_name   = var.resource_group.name
  private_dns_zone_name = azurerm_private_dns_zone.postgres.name
  virtual_network_id    = var.virtual_network_id
  tags                  = var.resource_group.tags
}

resource "random_password" "postgres" {
  for_each    = toset(values(local.logins))
  length      = 40
  special     = false
  min_upper   = 2
  min_lower   = 2
  min_numeric = 2
}

resource "azurerm_network_interface" "postgres" {
  name                = "nic-${var.name}"
  resource_group_name = var.resource_group.name
  location            = var.resource_group.location
  tags                = var.resource_group.tags

  ip_configuration {
    name                          = "private"
    subnet_id                     = var.subnet_id
    private_ip_address_allocation = "Dynamic"
  }
}

resource "azurerm_private_dns_a_record" "postgres" {
  name                = "db"
  zone_name           = azurerm_private_dns_zone.postgres.name
  resource_group_name = var.resource_group.name
  ttl                 = 60
  records             = [azurerm_network_interface.postgres.private_ip_address]
  tags                = var.resource_group.tags
}

resource "tls_private_key" "admin" {
  algorithm = "ED25519"
}

resource "azurerm_linux_virtual_machine" "postgres" {
  name                            = var.name
  resource_group_name             = var.resource_group.name
  location                        = var.resource_group.location
  size                            = var.vm_size
  network_interface_ids           = [azurerm_network_interface.postgres.id]
  admin_username                  = "felixadmin"
  disable_password_authentication = true
  disk_controller_type            = "SCSI"
  tags                            = var.resource_group.tags

  admin_ssh_key {
    username   = "felixadmin"
    public_key = tls_private_key.admin.public_key_openssh
  }

  source_image_reference {
    publisher = "Canonical"
    offer     = "ubuntu-24_04-lts"
    sku       = "server"
    version   = "latest"
  }

  os_disk {
    caching              = "ReadWrite"
    storage_account_type = "StandardSSD_LRS"
  }
}

resource "azurerm_managed_disk" "data" {
  name                          = "disk-${var.name}"
  resource_group_name           = var.resource_group.name
  location                      = var.resource_group.location
  storage_account_type          = "Premium_LRS"
  create_option                 = "Empty"
  disk_size_gb                  = var.disk_size_gb
  network_access_policy         = "DenyAll"
  public_network_access_enabled = false
  tags                          = var.resource_group.tags

  lifecycle {
    prevent_destroy = true
  }
}

resource "azurerm_virtual_machine_data_disk_attachment" "data" {
  managed_disk_id    = azurerm_managed_disk.data.id
  virtual_machine_id = azurerm_linux_virtual_machine.postgres.id
  lun                = 0
  caching            = "None"
}

resource "azurerm_virtual_machine_extension" "postgres" {
  name                       = "docker-postgresql"
  virtual_machine_id         = azurerm_linux_virtual_machine.postgres.id
  publisher                  = "Microsoft.Azure.Extensions"
  type                       = "CustomScript"
  type_handler_version       = "2.1"
  auto_upgrade_minor_version = true
  tags                       = var.resource_group.tags

  protected_settings = jsonencode({
    script = base64gzip(templatefile("${path.module}/install.sh.tftpl", {
      lun               = azurerm_virtual_machine_data_disk_attachment.data.lun
      image             = local.image
      database          = var.database_name
      apps_cidr         = var.apps_subnet_cidr
      migrator_password = random_password.postgres[local.logins.migrate].result
      server_cert       = tls_locally_signed_cert.postgres.cert_pem
      server_key        = tls_private_key.postgres.private_key_pem
    }))
  })

  lifecycle {
    replace_triggered_by = [azurerm_managed_disk.data.disk_size_gb]
  }
}
