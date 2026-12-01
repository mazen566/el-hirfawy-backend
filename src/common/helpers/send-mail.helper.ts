// import * as nodemailer from 'nodemailer';

// export async function sendMail(mailOptions: nodemailer.SendMailOptions) {
//   const transporter = nodemailer.createTransport({
//     service: 'gmail',
//     auth: {
//       user: process.env.EMAIL,
//       pass: process.env.PASSWORD,
//     },
//   });

//   await transporter.sendMail(mailOptions);
// }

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

  console.log('SMTP connection successful');

  // Send email
  const info = await transporter.sendMail({
    from: process.env.EMAIL,
    ...mailOptions,
  });

  console.log('Email sending result:', {
    messageId: info.messageId,
    accepted: info.accepted,
    rejected: info.rejected,
    response: info.response,
  });

  return info;
}
