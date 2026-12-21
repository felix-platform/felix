variable "web_digest" {
  type     = string
  nullable = false
}

locals {
  health_path = local.issuer == null ? "/auth/me" : "/auth/health"
}
