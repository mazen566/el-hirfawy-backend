import * as nodemailer from 'nodemailer';

export async function sendMail(mailOptions: nodemailer.SendMailOptions) {
  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.EMAIL,
      pass: process.env.PASSWORD,
    },
  });

  // Check SMTP connection
  await transporter.verify();

  // Send email
  const info = await transporter.sendMail({
    from: process.env.EMAIL,
    ...mailOptions,
  });

  return info;
}
