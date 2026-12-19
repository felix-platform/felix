variable "name" {
  description = "Short application identifier, unique in the subscription."
  type        = string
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

variable "location" {
  type    = string
  default = "japaneast"
}

variable "vnet_cidr" {
  description = "An unused private IPv4 /16 network."
  type        = string
  validation {
    condition     = can(cidrnetmask(var.vnet_cidr)) && endswith(var.vnet_cidr, "/16") && can(regex("^(10\\.|172\\.(1[6-9]|2[0-9]|3[01])\\.|192\\.168\\.)", var.vnet_cidr))
    error_message = "Provide a private IPv4 /16 CIDR."
  }
}

variable "postgres_vm_size" {
  type    = string
  default = "Standard_B2s"
}

variable "postgres_disk_size_gb" {
  type    = number
  default = 32
  validation {
    condition     = var.postgres_disk_size_gb >= 32 && var.postgres_disk_size_gb == floor(var.postgres_disk_size_gb)
    error_message = "Allocate at least 32 GiB in whole GiB."
  }
}

variable "worker_enabled" {
  description = "Provision the Worker, its managed identity, access grants and Azure Files storage."
  type        = bool
  default     = true
  nullable    = false
}

variable "tags" {
  type    = map(string)
  default = {}
}
