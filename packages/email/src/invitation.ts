import { render } from '@react-email/components';
import { envoyerMail, type EnvoiMail } from './client';
import { type InviteUserEmailProps, InviteUserEmail } from './templates';

export interface OptionsEnvoiInvitation {
    dryRun?: boolean;
}

export const sendInvitationEmail = async (
    inviteParams: InviteUserEmailProps,
    { dryRun = false }: OptionsEnvoiInvitation = {},
    envoi: EnvoiMail = envoyerMail,
) => {
    const { inviteeEmail, invitedByEmail, invitedByName } = inviteParams;

    if (dryRun) {
        const rendered = await render(InviteUserEmail(inviteParams));
        console.log(rendered);
        return;
    }

    return await envoi({
        to: inviteeEmail,
        subject: `Join ${invitedByName ?? invitedByEmail} on Onlook`,
        html: await render(InviteUserEmail(inviteParams)),
    });
};

export const constructInvitationLink = (publicUrl: string, invitationId: string, token: string) => {
    const url = new URL(`/invitation/${invitationId}`, publicUrl);
    url.searchParams.set('token', token);
    return url.toString();
};
