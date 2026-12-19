output "database_urls" {
  sensitive = true
  value = {
    for key, login in local.logins :
    key => "postgresql://${login}:${random_password.postgres[key].result}@${aws_db_instance.postgres.endpoint}/${var.database}?sslmode=verify-full&sslrootcert=/etc/felix/rds.pem"
  }
}
