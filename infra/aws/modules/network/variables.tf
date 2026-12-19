variable "name" {
  type = string
}

variable "cidr" {
  type = string
}

variable "production" {
  type = bool
}

variable "tasks" {
  type = set(string)
}

variable "tags" {
  type = map(string)
}
