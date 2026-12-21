resource "random_id" "session" {
  byte_length = 32
}

resource "random_id" "admin" {
  count       = var.admin_secret_name != null ? 1 : 0
  byte_length = 32
}

locals {
  generated = merge(
    {
      DATABASE_URL          = var.database_urls.app
      MIGRATOR_DATABASE_URL = var.database_urls.migrate
    },
    var.session_secret_name == null ? {} : { (var.session_secret_name) = random_id.session.hex },
    var.admin_secret_name == null ? {} : { (var.admin_secret_name) = random_id.admin[0].hex }
  )
  generated_keys = toset([for key, _ in local.generated : key])
}

resource "aws_secretsmanager_secret" "app" {
  for_each = setunion(var.manual_secret_names, local.generated_keys)
  name     = "${var.name}/${each.key}"
  tags     = var.tags
}

resource "aws_secretsmanager_secret_version" "generated" {
  for_each      = local.generated_keys
  secret_id     = aws_secretsmanager_secret.app[each.key].id
  secret_string = local.generated[each.key]
}
