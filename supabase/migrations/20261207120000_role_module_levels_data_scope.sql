-- RBAC: per-module access level and a role's data scope (owner request 2026-12-07).
--
-- role_permissions.level  NULL = the role's can_write / can_delete flags (today's behaviour);
--                         'read' | 'write' | 'delete' overrides them for that one module.
-- roles.data_scope        NULL = the legacy rule (role `sales_manager` or an active roster match is
--                         personal); 'own' = only leads assigned to the user inside registered
--                         projects; 'project' = the whole project, a roster match never narrows it.
-- save_role gains p_levels ({module: level|null}; NULL keeps the stored levels) and accepts
-- `data_scope` in p_fields. Additive: existing rows keep NULL, so nothing changes until an admin
-- sets a value. Code deployed before this migration keeps working (4 named arguments still resolve).

ALTER TABLE public.role_permissions ADD COLUMN IF NOT EXISTS level text;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'role_permissions_level_check') THEN
        ALTER TABLE public.role_permissions ADD CONSTRAINT role_permissions_level_check
            CHECK (level IS NULL OR level IN ('read', 'write', 'delete'));
    END IF;
END $$;

ALTER TABLE public.roles ADD COLUMN IF NOT EXISTS data_scope text;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'roles_data_scope_check') THEN
        ALTER TABLE public.roles ADD CONSTRAINT roles_data_scope_check
            CHECK (data_scope IS NULL OR data_scope IN ('own', 'project'));
    END IF;
END $$;

DROP FUNCTION IF EXISTS public.save_role(uuid, jsonb, text[], uuid);

CREATE OR REPLACE FUNCTION public.save_role(
    p_role_id uuid,
    p_fields jsonb,
    p_modules text[],
    p_actor uuid,
    p_levels jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
DECLARE
    v_role public.roles%ROWTYPE;
    v_action text;
BEGIN
    IF p_fields IS NULL OR jsonb_typeof(p_fields) <> 'object' THEN
        RAISE EXCEPTION 'Дүрийн мэдээлэл буруу байна' USING ERRCODE = '22023';
    END IF;
    IF p_levels IS NOT NULL AND jsonb_typeof(p_levels) <> 'object' THEN
        RAISE EXCEPTION 'Модулийн түвшин буруу байна' USING ERRCODE = '22023';
    END IF;

    IF p_role_id IS NULL THEN
        INSERT INTO public.roles (name, display_name, display_name_mn, description, can_write, can_delete, can_access_admin, is_system, data_scope)
        VALUES (
            p_fields->>'name',
            p_fields->>'display_name',
            p_fields->>'display_name_mn',
            NULLIF(p_fields->>'description', ''),
            COALESCE((p_fields->>'can_write')::boolean, false),
            COALESCE((p_fields->>'can_delete')::boolean, false),
            COALESCE((p_fields->>'can_access_admin')::boolean, false),
            false,
            NULLIF(p_fields->>'data_scope', '')
        )
        RETURNING * INTO v_role;
        v_action := 'role.create';
    ELSE
        -- Serialize concurrent saves of the same role.
        PERFORM 1 FROM public.roles WHERE id = p_role_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Дүр олдсонгүй' USING ERRCODE = 'P0002';
        END IF;
        UPDATE public.roles SET
            display_name = CASE WHEN p_fields ? 'display_name' THEN p_fields->>'display_name' ELSE display_name END,
            display_name_mn = CASE WHEN p_fields ? 'display_name_mn' THEN p_fields->>'display_name_mn' ELSE display_name_mn END,
            description = CASE WHEN p_fields ? 'description' THEN p_fields->>'description' ELSE description END,
            can_write = CASE WHEN p_fields ? 'can_write' THEN (p_fields->>'can_write')::boolean ELSE can_write END,
            can_delete = CASE WHEN p_fields ? 'can_delete' THEN (p_fields->>'can_delete')::boolean ELSE can_delete END,
            can_access_admin = CASE WHEN p_fields ? 'can_access_admin' THEN (p_fields->>'can_access_admin')::boolean ELSE can_access_admin END,
            data_scope = CASE WHEN p_fields ? 'data_scope' THEN NULLIF(p_fields->>'data_scope', '') ELSE data_scope END,
            updated_at = now()
        WHERE id = p_role_id
        RETURNING * INTO v_role;
        v_action := 'role.update';
    END IF;

    -- NULL keeps the current grants; an array replaces them (levels of kept modules stay).
    IF p_modules IS NOT NULL THEN
        DELETE FROM public.role_permissions WHERE role_id = v_role.id AND NOT (module = ANY (p_modules));
        INSERT INTO public.role_permissions (role_id, module)
        SELECT v_role.id, m FROM unnest(p_modules) AS m
        ON CONFLICT (role_id, module) DO NOTHING;
    END IF;

    -- Only the listed modules change; JSON null clears the override. Modules without a grant are ignored.
    IF p_levels IS NOT NULL THEN
        UPDATE public.role_permissions rp
        SET level = NULLIF(l.value, '')
        FROM jsonb_each_text(p_levels) AS l(key, value)
        WHERE rp.role_id = v_role.id AND rp.module = l.key;
    END IF;

    INSERT INTO public.admin_audit_log (actor_id, action, target_id, meta)
    VALUES (p_actor, v_action, v_role.id::text, jsonb_strip_nulls(jsonb_build_object(
        'name', v_role.name, 'levels', p_levels,
        'data_scope', CASE WHEN p_fields ? 'data_scope' THEN COALESCE(NULLIF(p_fields->>'data_scope', ''), 'legacy') END)));

    RETURN to_jsonb(v_role) || jsonb_build_object('role_permissions', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', rp.id, 'module', rp.module, 'level', rp.level) ORDER BY rp.module)
        FROM public.role_permissions rp
        WHERE rp.role_id = v_role.id
    ), '[]'::jsonb));
END;
$$;

REVOKE ALL ON FUNCTION public.save_role(uuid, jsonb, text[], uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_role(uuid, jsonb, text[], uuid, jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
