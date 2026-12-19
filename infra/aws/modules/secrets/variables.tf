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
