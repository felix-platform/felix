resource "random_id" "session" {
  byte_length = 32
}

resource "random_id" "admin" {
  count       = var.felix_auth ? 1 : 0
  byte_length = 32
}

locals {
  idp          = toset(var.felix_auth || var.public_client ? [] : ["IDP_ISSUER", "IDP_CLIENT_ID", "IDP_CLIENT_SECRET"])
  smtp         = toset(var.felix_auth && var.production ? ["SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM"] : [])
  registration = var.felix_auth && var.enable_client_registration ? toset(["FELIX_DEPLOY_TOKEN"]) : toset([])
  generated = merge({
    DATABASE_URL          = var.database_urls.app
    MIGRATOR_DATABASE_URL = var.database_urls.migrate
    }, var.felix_auth ? {
    BETTER_AUTH_SECRET = random_id.session.hex
    ADMIN_PASSWORD     = random_id.admin[0].hex
  } : (var.public_client ? {} : { SESSION_SECRET = random_id.session.hex }))
  generated_keys = toset([for key, _ in local.generated : key])
}

resource "aws_secretsmanager_secret" "app" {
  for_each = setunion(local.idp, local.smtp, local.registration, local.generated_keys)
  name     = "${var.name}/${each.key}"
  tags     = var.tags
}

resource "aws_secretsmanager_secret_version" "generated" {
  for_each      = local.generated_keys
  secret_id     = aws_secretsmanager_secret.app[each.key].id
  secret_string = local.generated[each.key]
}
