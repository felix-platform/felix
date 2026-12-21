variable "admin_secret_name" {
  type    = string
  default = null
}

variable "resource_group" {
  type = object({
    name     = string
    location = string
    tags     = map(string)
  })
}

variable "names" {
  type = object({
    app     = string
    migrate = string
  })
}

variable "tenant_id" {
  type = string
}

variable "provisioner_id" {
  type = string
}

variable "principal_ids" {
  type = map(string)
}

variable "database_urls" {
  type = object({
    app     = string
    migrate = string
  })
  sensitive = true
}

variable "purge_protection_enabled" {
  type = bool
}

variable "soft_delete_retention_days" {
  type = number
}
