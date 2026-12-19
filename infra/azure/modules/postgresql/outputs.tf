output "database_urls" {
  value = {
    for key, login in local.logins :
    key => "postgresql://${login}:${random_password.postgres[login].result}@${azurerm_postgresql_flexible_server.app.fqdn}:5432/${azurerm_postgresql_flexible_server_database.app.name}?sslmode=verify-full"
  }
  sensitive = true
}
