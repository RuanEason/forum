-- AlterTable
ALTER TABLE `User` ADD COLUMN `banReason` VARCHAR(500) NULL,
    ADD COLUMN `bannedAt` DATETIME(3) NULL,
    ADD COLUMN `bannedById` VARCHAR(191) NULL,
    ADD COLUMN `bannedUntil` DATETIME(3) NULL,
    ADD COLUMN `mutedUntil` DATETIME(3) NULL,
    ADD COLUMN `passwordChangeRequired` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `permissionsVersion` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `primaryGroupId` VARCHAR(191) NULL,
    ADD COLUMN `uid` INTEGER NULL,
    ADD COLUMN `username` VARCHAR(32) NULL;

-- CreateTable
CREATE TABLE `user_groups` (
    `id` VARCHAR(191) NOT NULL,
    `gid` INTEGER NULL,
    `slug` VARCHAR(64) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `description` VARCHAR(255) NULL,
    `color` VARCHAR(32) NULL,
    `legacyRole` VARCHAR(32) NULL,
    `isSystem` BOOLEAN NOT NULL DEFAULT false,
    `isDefault` BOOLEAN NOT NULL DEFAULT false,
    `priority` INTEGER NOT NULL DEFAULT 100,
    `ownerId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `user_groups_gid_key`(`gid`),
    UNIQUE INDEX `user_groups_slug_key`(`slug`),
    INDEX `user_groups_priority_idx`(`priority`),
    INDEX `user_groups_ownerId_idx`(`ownerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `permissions` (
    `key` VARCHAR(96) NOT NULL,
    `namespace` VARCHAR(32) NOT NULL,
    `action` VARCHAR(64) NOT NULL,
    `label` VARCHAR(96) NOT NULL,
    `description` VARCHAR(255) NULL,
    `isDangerous` BOOLEAN NOT NULL DEFAULT false,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `permissions_namespace_sortOrder_idx`(`namespace`, `sortOrder`),
    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `group_permissions` (
    `groupId` VARCHAR(191) NOT NULL,
    `permissionKey` VARCHAR(96) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `group_permissions_permissionKey_idx`(`permissionKey`),
    PRIMARY KEY (`groupId`, `permissionKey`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `user_group_members` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `groupId` VARCHAR(191) NOT NULL,
    `isOwner` BOOLEAN NOT NULL DEFAULT false,
    `expiresAt` DATETIME(3) NULL,
    `grantedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `user_group_members_groupId_expiresAt_idx`(`groupId`, `expiresAt`),
    INDEX `user_group_members_userId_idx`(`userId`),
    UNIQUE INDEX `user_group_members_userId_groupId_key`(`userId`, `groupId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `user_permission_overrides` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `permissionKey` VARCHAR(96) NOT NULL,
    `effect` ENUM('ALLOW', 'DENY') NOT NULL,
    `reason` VARCHAR(255) NULL,
    `expiresAt` DATETIME(3) NULL,
    `grantedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `user_permission_overrides_userId_idx`(`userId`),
    INDEX `user_permission_overrides_permissionKey_idx`(`permissionKey`),
    UNIQUE INDEX `user_permission_overrides_userId_permissionKey_key`(`userId`, `permissionKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `audit_logs` (
    `id` VARCHAR(191) NOT NULL,
    `actorId` VARCHAR(191) NULL,
    `actorName` VARCHAR(64) NULL,
    `actorGroups` VARCHAR(255) NULL,
    `action` VARCHAR(64) NOT NULL,
    `targetType` VARCHAR(32) NULL,
    `targetId` VARCHAR(64) NULL,
    `targetLabel` VARCHAR(191) NULL,
    `result` ENUM('SUCCESS', 'DENIED', 'ERROR') NOT NULL DEFAULT 'SUCCESS',
    `reason` VARCHAR(500) NULL,
    `before` JSON NULL,
    `after` JSON NULL,
    `ipAddress` VARCHAR(64) NULL,
    `userAgent` TEXT NULL,
    `metadata` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `audit_logs_actorId_createdAt_idx`(`actorId`, `createdAt`),
    INDEX `audit_logs_action_createdAt_idx`(`action`, `createdAt`),
    INDEX `audit_logs_targetType_targetId_createdAt_idx`(`targetType`, `targetId`, `createdAt`),
    INDEX `audit_logs_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `User_username_key` ON `User`(`username`);

-- CreateIndex
CREATE UNIQUE INDEX `User_uid_key` ON `User`(`uid`);

-- CreateIndex
CREATE INDEX `User_primaryGroupId_idx` ON `User`(`primaryGroupId`);

-- AddForeignKey
ALTER TABLE `User` ADD CONSTRAINT `User_primaryGroupId_fkey` FOREIGN KEY (`primaryGroupId`) REFERENCES `user_groups`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_groups` ADD CONSTRAINT `user_groups_ownerId_fkey` FOREIGN KEY (`ownerId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `group_permissions` ADD CONSTRAINT `group_permissions_groupId_fkey` FOREIGN KEY (`groupId`) REFERENCES `user_groups`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `group_permissions` ADD CONSTRAINT `group_permissions_permissionKey_fkey` FOREIGN KEY (`permissionKey`) REFERENCES `permissions`(`key`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_group_members` ADD CONSTRAINT `user_group_members_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_group_members` ADD CONSTRAINT `user_group_members_groupId_fkey` FOREIGN KEY (`groupId`) REFERENCES `user_groups`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_permission_overrides` ADD CONSTRAINT `user_permission_overrides_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_permission_overrides` ADD CONSTRAINT `user_permission_overrides_permissionKey_fkey` FOREIGN KEY (`permissionKey`) REFERENCES `permissions`(`key`) ON DELETE CASCADE ON UPDATE CASCADE;

