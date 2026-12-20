output "task_secrets" {
  value = {
    api = {
      for key, secret in aws_secretsmanager_secret.app : key => secret.arn
      if key != "MIGRATOR_DATABASE_URL"
    }
    worker = { DATABASE_URL = aws_secretsmanager_secret.app["DATABASE_URL"].arn }
    migrate = {
      DATABASE_URL         = aws_secretsmanager_secret.app["MIGRATOR_DATABASE_URL"].arn
      RUNTIME_DATABASE_URL = aws_secretsmanager_secret.app["DATABASE_URL"].arn
    }
  }
}

output "smtp_secrets" {
  value = { for key in local.smtp : key => aws_secretsmanager_secret.app[key].name }
}

output "idp_secrets" {
  value = { for key in local.idp : key => aws_secretsmanager_secret.app[key].name }
}
