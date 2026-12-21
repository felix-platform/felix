variable "web_digest" {
  type    = string
  default = null
  validation {
    condition     = var.stage != "apps" || var.web_digest != null
    error_message = "Supply a web image digest for the apps stage."
  }
}

locals {
  health_path = local.issuer == null ? "/auth/me" : "/auth/health"
}
