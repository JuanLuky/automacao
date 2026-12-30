import { MigrationInterface, QueryRunner } from "typeorm";

export class AddMessageEnvioFalhou1798600000000 implements MigrationInterface {
    name = 'AddMessageEnvioFalhou1798600000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "messages" ADD "envio_falhou" boolean NOT NULL DEFAULT false`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "messages" DROP COLUMN "envio_falhou"`);
    }

}
