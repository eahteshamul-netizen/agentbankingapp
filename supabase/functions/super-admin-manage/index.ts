import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const adminClient = createClient(supabaseUrl, serviceKey);

    const authHeader = req.headers.get('Authorization') ?? '';
    const token = authHeader.replace('Bearer ', '');
    const { data: authData, error: authErr } = await adminClient.auth.getUser(token);

    if (authErr || !authData.user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: callerProfile, error: profileErr } = await adminClient
      .from('outlet_users')
      .select('role')
      .eq('user_id', authData.user.id)
      .single();

    if (profileErr || callerProfile?.role !== 'super_admin') {
      return new Response(JSON.stringify({ error: 'Super-Admin access required' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = await req.json();
    const { action } = body;

    // ------------------------------------------------------------------------
    // ACTION: CREATE OUTLET + PAIRED MAKER & EDITOR USERS (7-DAY TRIAL)
    // ------------------------------------------------------------------------
    if (action === 'create_outlet') {
      const {
        outlet_id,
        outlet_name,
        bank_name,
        email_address,
        controlling_branch,
        district,
        phone,
        address,
        maker_login_code,
        maker_email,
        maker_password,
        maker_name,
        editor_login_code,
        editor_email,
        editor_password,
        editor_name,
      } = body;

      const trialEndsAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

      const { error: outletErr } = await adminClient.from('outlets').insert({
        outlet_id,
        outlet_name,
        bank_name,
        email_address,
        controlling_branch,
        district,
        phone,
        address,
        status: 'active',
        subscription_plan: 'trial',
        trial_ends_at: trialEndsAt,
        subscription_expires_at: trialEndsAt,
      });

      if (outletErr) throw outletErr;

      const createdUsers: Array<{ role: string; login_code: string; user_id: string }> = [];

      for (const spec of [
        {
          role: 'maker',
          login_code: maker_login_code,
          email: maker_email,
          password: maker_password,
          full_name: maker_name,
        },
        {
          role: 'editor',
          login_code: editor_login_code,
          email: editor_email,
          password: editor_password,
          full_name: editor_name,
        },
      ]) {
        const { data: createdAuth, error: createUserErr } = await adminClient.auth.admin.createUser({
          email: spec.email,
          password: spec.password,
          email_confirm: true,
        });
        if (createUserErr || !createdAuth.user) {
          throw createUserErr ?? new Error(`Failed to create auth user for ${spec.login_code}`);
        }

        const { error: mapErr } = await adminClient.from('outlet_users').insert({
          user_id: createdAuth.user.id,
          login_code: spec.login_code,
          full_name: spec.full_name,
          outlet_id,
          role: spec.role,
        });
        if (mapErr) throw mapErr;

        createdUsers.push({
          role: spec.role,
          login_code: spec.login_code,
          user_id: createdAuth.user.id,
        });
      }

      return new Response(
        JSON.stringify({ ok: true, outlet_id, trial_ends_at: trialEndsAt, users: createdUsers }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // ------------------------------------------------------------------------
    // ACTION: EXTEND SUBSCRIPTION (1-MONTH OR 1-YEAR PER OUTLET)
    // ------------------------------------------------------------------------
    if (action === 'extend_subscription') {
      const { outlet_id, plan } = body; // 'monthly' | 'yearly'
      if (!['monthly', 'yearly'].includes(plan)) {
        throw new Error("Plan must be 'monthly' or 'yearly'");
      }

      const { data: outletRow, error: fetchErr } = await adminClient
        .from('outlets')
        .select('subscription_expires_at')
        .eq('outlet_id', outlet_id)
        .single();
      if (fetchErr) throw fetchErr;

      const baseDate =
        outletRow.subscription_expires_at && new Date(outletRow.subscription_expires_at) > new Date()
          ? new Date(outletRow.subscription_expires_at)
          : new Date();

      const nextExpiry = new Date(baseDate);
      if (plan === 'monthly') {
        nextExpiry.setMonth(nextExpiry.getMonth() + 1);
      } else {
        nextExpiry.setFullYear(nextExpiry.getFullYear() + 1);
      }

      const { error: updErr } = await adminClient
        .from('outlets')
        .update({
          subscription_plan: plan,
          subscription_expires_at: nextExpiry.toISOString(),
          status: 'active',
        })
        .eq('outlet_id', outlet_id);

      if (updErr) throw updErr;

      return new Response(
        JSON.stringify({ ok: true, outlet_id, plan, subscription_expires_at: nextExpiry.toISOString() }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // ------------------------------------------------------------------------
    // ACTION: TOGGLE OUTLET STATUS (ACTIVE / SUSPENDED)
    // ------------------------------------------------------------------------
    if (action === 'toggle_outlet_status') {
      const { outlet_id, status } = body; // 'active' | 'suspended'
      if (!['active', 'suspended'].includes(status)) {
        throw new Error("Status must be 'active' or 'suspended'");
      }
      const { error } = await adminClient
        .from('outlets')
        .update({ status })
        .eq('outlet_id', outlet_id);
      if (error) throw error;

      return new Response(JSON.stringify({ ok: true, outlet_id, status }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // ------------------------------------------------------------------------
    // ACTION: RESET USER PASSWORD
    // ------------------------------------------------------------------------
    if (action === 'reset_password') {
      const { user_id, new_password } = body;
      const { error } = await adminClient.auth.admin.updateUserById(user_id, {
        password: new_password,
      });
      if (error) throw error;

      return new Response(JSON.stringify({ ok: true, user_id }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // ------------------------------------------------------------------------
    // ACTION: PERMANENTLY DELETE A SINGLE USER ID
    // ------------------------------------------------------------------------
    if (action === 'delete_user') {
      const { user_id } = body;
      const { error: authDelErr } = await adminClient.auth.admin.deleteUser(user_id);
      if (authDelErr) throw authDelErr;
      await adminClient.from('outlet_users').delete().eq('user_id', user_id);

      return new Response(JSON.stringify({ ok: true, deleted_user_id: user_id }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // ------------------------------------------------------------------------
    // ACTION: PERMANENTLY DELETE ENTIRE OUTLET + ALL USERS & ASSOCIATED DATA
    // ------------------------------------------------------------------------
    if (action === 'delete_outlet') {
      const { outlet_id, confirm_text } = body;
      if (confirm_text !== `DELETE ${outlet_id}`) {
        return new Response(
          JSON.stringify({ error: `Confirmation mismatch. Type: DELETE ${outlet_id}` }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const { data: usersInOutlet, error: listErr } = await adminClient
        .from('outlet_users')
        .select('user_id')
        .eq('outlet_id', outlet_id);
      if (listErr) throw listErr;

      for (const u of usersInOutlet ?? []) {
        await adminClient.auth.admin.deleteUser(u.user_id);
      }

      const { error: outletDelErr } = await adminClient
        .from('outlets')
        .delete()
        .eq('outlet_id', outlet_id);
      if (outletDelErr) throw outletDelErr;

      return new Response(JSON.stringify({ ok: true, deleted_outlet_id: outlet_id }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: 'Unsupported action' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: (err as Error).message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});