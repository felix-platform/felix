variable "name" {
  type = string
}

variable "database" {
  type = string
}

variable "instance_class" {
  type = string
}

variable "production" {
  type = bool
}

variable "subnet_ids" {
  type = list(string)
}

variable "security_group_id" {
  type = string
}

variable "tags" {
  type = map(string)
}
