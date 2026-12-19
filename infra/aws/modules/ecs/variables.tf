variable "name" {
  type = string
}

variable "tasks" {
  type = set(string)
}

variable "security_groups" {
  type = map(string)
}

variable "repositories" {
  type = map(string)
}

variable "secrets" {
  type = map(map(string))
}

variable "tags" {
  type = map(string)
}
