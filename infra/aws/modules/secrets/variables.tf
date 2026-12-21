variable "manual_secret_names" {
  type = set(string)
}

variable "session_secret_name" {
  type = string
}

variable "admin_secret_name" {
  type    = string
  default = null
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
