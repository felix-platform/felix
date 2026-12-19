variable "resource_group" {
  type = object({
    name     = string
    location = string
    tags     = map(string)
  })
}

variable "name" {
  type = string
}

variable "apps_subnet_id" {
  type = string
}

variable "environment_id" {
  type = string
}
