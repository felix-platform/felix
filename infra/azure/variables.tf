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

variable "postgres_sku" {
  type    = string
  default = "B_Standard_B1ms"
}

variable "felix_idp_issuer" {
  description = "Set the public Felix Auth HTTPS origin for a Felix SDK application. Omit for legacy OIDC applications."
  type        = string
  default     = null
  validation {
    condition     = var.felix_idp_issuer == null || (!var.felix_auth && can(regex("^https://[a-z0-9.-]+(:[0-9]+)?$", var.felix_idp_issuer)))
    error_message = "Specify an HTTPS origin without a trailing slash for an application only."
  }
}

variable "felix_auth" {
  description = "Create a dedicated Felix Auth deployment with no application worker or web sidecar."
  type        = bool
  default     = false
  nullable    = false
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
