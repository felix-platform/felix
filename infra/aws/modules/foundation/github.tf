variable "github" {
  description = "Optional GitHub deployment role. Use the exact repository portion of the OIDC subject, including numeric IDs when immutable subjects are enabled."
  type = object({
    environment         = string
    read_staging_images = optional(bool, false)
    repository          = string
    release_bucket      = optional(string)
    staging_account_id  = optional(string)
  })
  default = null
  validation {
    condition = var.github == null ? true : (
      can(regex("^[a-zA-Z0-9-]+(@[0-9]+)?/[a-zA-Z0-9_.-]+(@[0-9]+)?$", var.github.repository)) &&
      (var.github.release_bucket == null || can(regex("^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$", var.github.release_bucket))) &&
      (var.github.staging_account_id == null || can(regex("^[0-9]{12}$", var.github.staging_account_id)))
    )
    error_message = "Check the OIDC repository and any Auth release bucket or staging account."
  }
}

module "github_actions" {
  source = "../github-actions"
  count  = var.github == null ? 0 : 1

  name                = var.name
  github_environment  = var.github.environment
  read_staging_images = var.github.read_staging_images
  environment         = var.environment
  repository          = var.github.repository
  bucket              = var.github.release_bucket
  account             = data.aws_caller_identity.current.account_id
  staging_account     = coalesce(var.github.staging_account_id, data.aws_caller_identity.current.account_id)
  region              = data.aws_region.current.region
  execution_roles = concat(
    [for task in values(module.ecs.tasks) : task.execution_role],
    [for storage in module.storage : storage.mount.task_role_arn]
  )
  tags = local.tags
}

output "deploy_role_arn" {
  value = one(module.github_actions[*].arn)
}
