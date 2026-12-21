variable "name" {
  description = "Short application identifier, unique in the subscription."
  type        = string
}

variable "environment" {
  type = string
}

variable "location" {
  type    = string
  default = "japaneast"
}

variable "vnet_cidr" {
  description = "An unused private IPv4 /16 network."
  type        = string
}

variable "postgres_sku" {
  type    = string
  default = "B_Standard_B1ms"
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

variable "felix_idp_issuer" {
  description = "Set the public Felix Auth HTTPS origin for a Felix SDK application. Omit for legacy OIDC applications."
  type        = string
  default     = null
  validation {
    condition     = var.felix_idp_issuer == null || can(regex("^https://[a-z0-9.-]+(:[0-9]+)?$", var.felix_idp_issuer))
    error_message = "Specify an HTTPS origin without a trailing slash for an application only."
  }
}
