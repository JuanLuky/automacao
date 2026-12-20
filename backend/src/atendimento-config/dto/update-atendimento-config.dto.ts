import { IsEnum, IsNotEmpty, IsOptional, IsString, IsUUID, ValidateIf } from 'class-validator';
import { ModoAtendimento } from '../entities/atendimento-config.entity';

export class UpdateAtendimentoConfigDto {
  @IsOptional()
  @IsEnum(ModoAtendimento)
  modo?: ModoAtendimento;

  // null = volta pro padrão (primeiro setor ativo).
  @IsOptional()
  @ValidateIf((dto) => dto.departamento_unico_id !== null)
  @IsUUID()
  departamento_unico_id?: string | null;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  mensagem_boas_vindas?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  mensagem_menu?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  mensagem_confirmacao_setor?: string;
}
