variable "web_enabled" {
  type    = bool
  default = true
}

variable "name" {
  type = string
}

variable "tags" {
  type = map(string)
}
