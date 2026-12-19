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
}

variable "sku" {
  type = string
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
