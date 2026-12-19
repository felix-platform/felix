output "vpc_id" {
  value = aws_vpc.app.id
}

output "public_subnet_ids" {
  value = aws_subnet.public[*].id
}

output "app_subnet_ids" {
  value = aws_subnet.app[*].id
}

output "database_subnet_ids" {
  value = aws_subnet.database[*].id
}

output "alb_security_group_id" {
  value = aws_security_group.alb.id
}

output "database_security_group_id" {
  value = aws_security_group.database.id
}

output "task_security_group_ids" {
  value = { for k, sg in aws_security_group.task : k => sg.id }
}
