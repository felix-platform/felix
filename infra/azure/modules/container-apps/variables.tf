variable "deployment" {
  description = "The deployment output from the Azure foundation."
  type = object({
    name           = string
    environment    = string
    group          = string
    environment_id = string
    registry       = string
    vault_uri      = string
    identities     = map(string)
    tags           = map(string)
    origin         = string
    worker_enabled = bool
    storage_name   = string
  })
}

variable "api_environment" {
  type = map(string)
}

variable "worker_command" {
  type    = list(string)
  default = null
  validation {
    condition     = !var.deployment.worker_enabled || try(length(var.worker_command) > 0, false)
    error_message = "Supply a command for the enabled worker."
  }
}

variable "api_secrets" {
  type = map(string)
}

variable "health_path" {
  type = string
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
