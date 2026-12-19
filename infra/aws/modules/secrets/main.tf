resource "random_id" "session" {
  byte_length = 32
}

locals {
  idp            = toset(["IDP_ISSUER", "IDP_CLIENT_ID", "IDP_CLIENT_SECRET"])
  generated_keys = toset([for key, _ in local.generated : key])
  generated = {
    DATABASE_URL          = var.database_urls.app
    MIGRATOR_DATABASE_URL = var.database_urls.migrate
    SESSION_SECRET        = random_id.session.hex
  }
}

resource "aws_secretsmanager_secret" "app" {
  for_each = setunion(local.idp, local.generated_keys)
  name     = "${var.name}/${each.key}"
  tags     = var.tags
}

resource "aws_secretsmanager_secret_version" "generated" {
  for_each      = local.generated_keys
  secret_id     = aws_secretsmanager_secret.app[each.key].id
  secret_string = local.generated[each.key]
}
