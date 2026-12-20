variable "enable_client_registration" {
  type    = bool
  default = false
}

variable "public_client" {
  type    = bool
  default = false
}

variable "felix_auth" {
  type    = bool
  default = false
}

variable "production" {
  type    = bool
  default = false
}

variable "name" {
  type = string
}

variable "tags" {
  type = map(string)
}

variable "database_urls" {
  type      = object({ app = string, migrate = string })
  sensitive = true
}
