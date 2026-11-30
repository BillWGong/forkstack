CREATE TABLE `cli_login` (
	`id` text PRIMARY KEY NOT NULL,
	`secretHash` text NOT NULL,
	`code` text NOT NULL,
	`userId` text,
	`expiresAt` integer NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
