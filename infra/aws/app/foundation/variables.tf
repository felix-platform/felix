variable "name" {
  type = string
}

variable "environment" {
  type = string
}

variable "vpc_cidr" {
  type = string
}

variable "hostname" {
  description = "Unused public hostname in the Route 53 hosted zone."
  type        = string
}

variable "hosted_zone_id" {
  description = "ID of a public Route 53 zone managed by the foundation account."
  type        = string
}

variable "postgres_instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "worker_enabled" {
  type     = bool
  default  = true
  nullable = false
}

variable "tags" {
  type    = map(string)
  default = {}
}

variable "felix_idp_issuer" {
  description = "Set the public Felix Auth HTTPS origin for a Felix SDK application. Omit for legacy OIDC applications."
  type        = string
  default     = null
  validation {
    condition     = var.felix_idp_issuer == null || can(regex("^https://[a-z0-9.-]+(:[0-9]+)?$", var.felix_idp_issuer))
    error_message = "Specify an HTTPS origin without a trailing slash for an application only."
  }
}

variable "github" {
  description = "Optional GitHub deployment role. Use the exact repository portion of the OIDC subject, including numeric IDs when immutable subjects are enabled."
  type = object({
    repository         = string
    release_bucket     = string
    staging_account_id = optional(string)
  })
  default = null
}
