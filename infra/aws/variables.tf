variable "name" {
  type = string
  validation {
    condition     = can(regex("^[a-z][a-z0-9]{1,9}$", var.name))
    error_message = "Use 2–10 lowercase letters and digits, starting with a letter."
  }
}

variable "environment" {
  type = string
  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "Choose staging or production."
  }
}

variable "vpc_cidr" {
  type = string
  validation {
    condition     = can(cidrnetmask(var.vpc_cidr)) && endswith(var.vpc_cidr, "/16") && can(regex("^(10[.]|172[.](1[6-9]|2[0-9]|3[01])[.]|192[.]168[.])", var.vpc_cidr))
    error_message = "Provide a private IPv4 /16 CIDR."
  }
}

variable "hostname" {
  description = "Unused public hostname in the Route 53 hosted zone."
  type        = string
  validation {
    condition     = length(var.hostname) <= 64 && can(regex("^([a-z0-9]([a-z0-9-]*[a-z0-9])?[.])+[a-z]{2,}$", var.hostname))
    error_message = "Provide a lowercase DNS hostname for the ACM certificate."
  }
}

variable "hosted_zone_id" {
  description = "ID of a public Route 53 zone managed by the foundation account."
  type        = string
}

variable "postgres_instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "felix_idp_issuer" {
  description = "Set the public Felix Auth HTTPS origin for a managed application. Omit for legacy OIDC applications."
  type        = string
  default     = null
  validation {
    condition     = var.felix_idp_issuer == null || (!var.felix_auth && can(regex("^https://[a-z0-9.-]+(:[0-9]+)?$", var.felix_idp_issuer)))
    error_message = "Specify an HTTPS origin without a trailing slash for an application only."
  }
}

variable "enable_client_registration" {
  description = "Provision a registration key slot for a dedicated Felix Auth service."
  type        = bool
  default     = false
  validation {
    condition     = !var.enable_client_registration || var.felix_auth
    error_message = "Only a dedicated Felix Auth deployment may receive the registration key."
  }
}

variable "felix_auth" {
  description = "Create a dedicated Felix Auth deployment with no application worker or web sidecar."
  type        = bool
  default     = false
  nullable    = false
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
