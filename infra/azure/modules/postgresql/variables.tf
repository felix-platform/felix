variable "resource_group" {
  type = object({
    name     = string
    location = string
    tags     = map(string)
  })
}

variable "name" {
  type = string
}

variable "database_name" {
  type = string
  validation {
    condition     = can(regex("^[a-z][a-z0-9]{1,9}$", var.database_name))
    error_message = "Use a lowercase alphanumeric database name starting with a letter."
  }
}

variable "vm_size" {
  type = string
}

variable "disk_size_gb" {
  type = number
}

variable "apps_subnet_cidr" {
  type = string
  validation {
    condition     = can(cidrnetmask(var.apps_subnet_cidr))
    error_message = "The application subnet must be an IPv4 CIDR."
  }
}

variable "backup_retention_days" {
  type = number
}

variable "virtual_network_id" {
  type = string
}

variable "subnet_id" {
  type = string
}

variable "private_dns_zone_name" {
  type = string
}
