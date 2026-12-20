variable "health_path" {
  type    = string
  default = "/auth/me"
}

variable "name" {
  type = string
}

variable "hostname" {
  type = string
}

variable "hosted_zone_id" {
  type = string
}

variable "vpc_id" {
  type = string
}

variable "public_subnet_ids" {
  type = list(string)
}

variable "security_group_id" {
  type = string
}

variable "tags" {
  type = map(string)
}
