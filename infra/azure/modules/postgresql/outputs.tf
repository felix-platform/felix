output "database_urls" {
  value = {
    for key, login in local.logins :
    key => "postgresql://${login}:${random_password.postgres[login].result}@${local.hostname}:5432/${var.database_name}?sslmode=verify-full&sslrootcert=/run/felix/database-ca"
  }
  sensitive = true
  depends_on = [
    azurerm_virtual_machine_extension.postgres,
    azurerm_private_dns_a_record.postgres,
    azurerm_private_dns_zone_virtual_network_link.postgres,
  ]
}

output "database_ca" {
  value = tls_self_signed_cert.ca.cert_pem
}
