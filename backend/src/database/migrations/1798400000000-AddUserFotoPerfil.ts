import { MigrationInterface, QueryRunner } from "typeorm";

export class AddUserFotoPerfil1798400000000 implements MigrationInterface {
    name = 'AddUserFotoPerfil1798400000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        // Foto de perfil do usuário no painel: o arquivo fica em
        // uploads/perfis/<id>.jpg; a coluna é só a versão (null = sem foto).
        await queryRunner.query(`ALTER TABLE "users" ADD "foto_atualizada_em" TIMESTAMP WITH TIME ZONE`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "foto_atualizada_em"`);
    }

}
