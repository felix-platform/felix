variable "web_digest" {
  type     = string
  nullable = false
  validation {
    condition     = can(regex("^sha256:[0-9a-f]{64}$", var.web_digest))
    error_message = "Use an immutable image digest."
  }
}

locals {
  health_path = local.issuer == null ? "/auth/me" : "/auth/health"
}
