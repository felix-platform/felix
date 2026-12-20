variable "deployment" {
  description = "The deployment output from the Azure foundation."
  type = object({
    enable_client_registration = optional(bool, false)
    felix_auth                 = optional(bool, false)
    felix_idp_issuer           = optional(string)
    name                       = string
    environment                = string
    group                      = string
    environment_id             = string
    registry                   = string
    vault_uri                  = string
    identities                 = map(string)
    tags                       = map(string)
    origin                     = string
    worker_enabled             = bool
    storage_name               = string
  })
}

variable "backend_digest" {
  type = string
  validation {
    condition     = can(regex("^sha256:[0-9a-f]{64}$", var.backend_digest))
    error_message = "Use an immutable backend image digest."
  }
}

variable "web_digest" {
  type    = string
  default = null
  validation {
    condition     = var.web_digest == null || can(regex("^sha256:[0-9a-f]{64}$", var.web_digest))
    error_message = "Use an immutable web image digest."
  }
}

variable "worker_output_path" {
  type    = string
  default = "/app/apps/api/output"
}
