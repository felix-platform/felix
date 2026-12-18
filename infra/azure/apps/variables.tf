variable "deployment" {
  description = "The deployment output from the Azure foundation."
  type = object({
    name           = string
    environment    = string
    location       = string
    subscription   = string
    group          = string
    environment_id = string
    registry       = string
    vault_uri      = string
    identities     = map(string)
    tags           = map(string)
    origin         = string
    storage_name   = string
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
  type = string
  validation {
    condition     = can(regex("^sha256:[0-9a-f]{64}$", var.web_digest))
    error_message = "Use an immutable web image digest."
  }
}

variable "worker_enabled" {
  type    = bool
  default = true
}

variable "worker_output_path" {
  type    = string
  default = "/app/apps/api/output"
}
