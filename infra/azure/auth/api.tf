locals {
  api_environment = {
    ORIGIN     = var.deployment.origin
    DEPLOYMENT = var.deployment.environment
  }
  api_secrets = merge(
    {
      DATABASE_URL       = "database-url"
      BETTER_AUTH_SECRET = "session-secret"
      ADMIN_PASSWORD     = "admin-password"
    },
    var.deployment.environment == "production" ? {
      SMTP_HOST     = "smtp-host"
      SMTP_USER     = "smtp-user"
      SMTP_PASSWORD = "smtp-password"
      SMTP_FROM     = "smtp-from"
    } : {}
  )
}

module "apps" {
  source = "../modules/container-apps"
  count  = var.stage == "apps" ? 1 : 0

  deployment      = var.deployment
  backend_digest  = var.backend_digest
  api_environment = local.api_environment
  api_secrets     = local.api_secrets
  health_path     = "/health"
}

output "origin" {
  value = one(module.apps[*].origin)
}
