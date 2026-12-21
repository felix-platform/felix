variable "deployment" {
  description = "The deployment output from the Azure foundation."
  type = object({
    name           = string
    subscription   = string
    location       = string
    group          = string
    environment_id = string
    registry       = string
    vault_uri      = string
    identities     = map(string)
    tags           = map(string)
    migrator_uri   = string
  })
}

variable "backend_digest" {
  type = string
  validation {
    condition     = can(regex("^sha256:[0-9a-f]{64}$", var.backend_digest))
    error_message = "Use an immutable backend image digest."
  }
}

variable "command" {
  type     = list(string)
  nullable = false
  validation {
    condition     = length(var.command) > 0
    error_message = "Supply the migration command."
  }
}

variable "release_id" {
  type     = string
  nullable = false
}
