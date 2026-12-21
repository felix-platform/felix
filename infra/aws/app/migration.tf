variable "command" {
  description = "Database migration command in the backend image."
  type        = list(string)
  default     = null
  validation {
    condition     = var.stage != "migration" || try(length(var.command) > 0, false)
    error_message = "Supply the database migration command for the migration stage."
  }
}

module "migration" {
  source = "../modules/ecs-task"
  count  = var.stage == "migration" ? 1 : 0

  deployment     = var.deployment
  backend_digest = var.backend_digest
  workload       = "migrate"
  command        = var.command
}

output "arn" {
  value = one(module.migration[*].arn)
}
