variable "deployment" {
  description = "Non-secret deployment output from the Felix AWS foundation."
  type = object({
    felix_auth       = optional(bool, false)
    felix_idp_issuer = optional(string)
    name             = string
    environment      = string
    region           = string
    registry         = string
    origin           = string
    cluster          = string
    subnets          = list(string)
    target_group     = string
    worker_enabled   = bool
    tasks = map(object({
      execution_role = string
      security_group = string
      log_group      = string
      secrets        = map(string)
    }))
    storage = object({
      file_system_id  = string
      access_point_id = string
      task_role_arn   = string
    })
    tags = map(string)
  })
}

variable "workload" {
  type = string
  validation {
    condition     = contains(["migrate", "api", "worker"], var.workload)
    error_message = "Choose migrate, api or worker."
  }
}

variable "felix_idp_client_id" {
  description = "Public client ID issued manually in this environment's Felix Auth console."
  type        = string
  default     = null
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

variable "command" {
  type    = list(string)
  default = null
}

variable "worker_output_path" {
  type    = string
  default = "/app/apps/api/output"
}
